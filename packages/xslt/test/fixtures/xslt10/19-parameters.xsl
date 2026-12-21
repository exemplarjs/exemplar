<?xml version="1.0"?>
<!-- Recursive named templates with parameters, defaults given as content, and a parameter the template does not declare. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <xsl:template name="factorial">
    <xsl:param name="n"/>
    <xsl:param name="product" select="1"/>
    <xsl:choose>
      <xsl:when test="$n &lt;= 1"><xsl:value-of select="$product"/></xsl:when>
      <xsl:otherwise>
        <xsl:call-template name="factorial">
          <xsl:with-param name="n" select="$n - 1"/>
          <xsl:with-param name="product" select="$product * $n"/>
        </xsl:call-template>
      </xsl:otherwise>
    </xsl:choose>
  </xsl:template>
  <xsl:template name="fibonacci">
    <xsl:param name="count"/>
    <xsl:param name="a" select="0"/>
    <xsl:param name="b" select="1"/>
    <xsl:if test="$count &gt; 0">
      <xsl:value-of select="$a"/>
      <xsl:if test="$count &gt; 1">,</xsl:if>
      <xsl:call-template name="fibonacci">
        <xsl:with-param name="count" select="$count - 1"/>
        <xsl:with-param name="a" select="$b"/>
        <xsl:with-param name="b" select="$a + $b"/>
      </xsl:call-template>
    </xsl:if>
  </xsl:template>
  <xsl:template name="greet">
    <xsl:param name="who">world</xsl:param>
    <xsl:param name="punctuation" select="'!'"/>
    <xsl:value-of select="concat('Hello, ', $who, $punctuation)"/>
  </xsl:template>
  <xsl:template match="/">
    <out>
      <factorial><xsl:call-template name="factorial"><xsl:with-param name="n" select="10"/></xsl:call-template></factorial>
      <factorial><xsl:call-template name="factorial"><xsl:with-param name="n" select="'5'"/></xsl:call-template></factorial>
      <fibonacci><xsl:call-template name="fibonacci"><xsl:with-param name="count" select="12"/></xsl:call-template></fibonacci>
      <greeting><xsl:call-template name="greet"/></greeting>
      <greeting>
        <xsl:call-template name="greet">
          <xsl:with-param name="who" select="/catalog/book[1]/author"/>
          <xsl:with-param name="mood" select="'cheerful'"/>
        </xsl:call-template>
      </greeting>
    </out>
  </xsl:template>
</xsl:stylesheet>
