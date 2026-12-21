<?xml version="1.0"?>
<!-- Named templates that recurse: replacing text, splitting a list, reversing a string, and adding up a node-set. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:dc="http://purl.org/dc/elements/1.1/" exclude-result-prefixes="dc">
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <xsl:template name="replace">
    <xsl:param name="text"/>
    <xsl:param name="from"/>
    <xsl:param name="to"/>
    <xsl:choose>
      <xsl:when test="contains($text, $from)">
        <xsl:value-of select="substring-before($text, $from)"/>
        <xsl:value-of select="$to"/>
        <xsl:call-template name="replace">
          <xsl:with-param name="text" select="substring-after($text, $from)"/>
          <xsl:with-param name="from" select="$from"/>
          <xsl:with-param name="to" select="$to"/>
        </xsl:call-template>
      </xsl:when>
      <xsl:otherwise><xsl:value-of select="$text"/></xsl:otherwise>
    </xsl:choose>
  </xsl:template>
  <xsl:template name="split">
    <xsl:param name="list"/>
    <xsl:variable name="rest" select="normalize-space($list)"/>
    <xsl:if test="$rest">
      <xsl:variable name="head" select="normalize-space(substring-before(concat($rest, ','), ','))"/>
      <tag><xsl:value-of select="$head"/></tag>
      <xsl:call-template name="split">
        <xsl:with-param name="list" select="substring-after($rest, ',')"/>
      </xsl:call-template>
    </xsl:if>
  </xsl:template>
  <xsl:template name="reverse">
    <xsl:param name="text"/>
    <xsl:if test="string-length($text) &gt; 0">
      <xsl:call-template name="reverse">
        <xsl:with-param name="text" select="substring($text, 2)"/>
      </xsl:call-template>
      <xsl:value-of select="substring($text, 1, 1)"/>
    </xsl:if>
  </xsl:template>
  <xsl:template name="total">
    <xsl:param name="prices"/>
    <xsl:param name="sum" select="0"/>
    <xsl:choose>
      <xsl:when test="$prices">
        <xsl:variable name="price" select="$prices[1]"/>
        <xsl:call-template name="total">
          <xsl:with-param name="prices" select="$prices[position() &gt; 1]"/>
          <xsl:with-param name="sum" select="$sum + (number($price) * (number($price) = number($price)))"/>
        </xsl:call-template>
      </xsl:when>
      <xsl:otherwise><xsl:value-of select="format-number($sum, '0.00')"/></xsl:otherwise>
    </xsl:choose>
  </xsl:template>
  <xsl:template match="/catalog">
    <out>
      <replaced>
        <xsl:call-template name="replace">
          <xsl:with-param name="text" select="book[2]/dc:title"/>
          <xsl:with-param name="from" select="' '"/>
          <xsl:with-param name="to" select="'_'"/>
        </xsl:call-template>
      </replaced>
      <xsl:for-each select="book">
        <tags book="{@id}">
          <xsl:call-template name="split">
            <xsl:with-param name="list" select="tags"/>
          </xsl:call-template>
        </tags>
      </xsl:for-each>
      <reversed>
        <xsl:call-template name="reverse">
          <xsl:with-param name="text" select="book[4]/dc:title"/>
        </xsl:call-template>
      </reversed>
      <total>
        <xsl:call-template name="total">
          <xsl:with-param name="prices" select="book/price"/>
        </xsl:call-template>
      </total>
    </out>
  </xsl:template>
</xsl:stylesheet>
