<?xml version="1.0"?>
<!-- A result tree fragment built in a variable, turned into nodes with exsl:node-set, and copied and counted. -->
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:exsl="http://exslt.org/common" xmlns:dc="http://purl.org/dc/elements/1.1/"
    extension-element-prefixes="exsl" exclude-result-prefixes="dc">
  <xsl:output method="xml" omit-xml-declaration="yes"/>
  <xsl:variable name="cheap">
    <xsl:for-each select="/catalog/book[price &lt; 10]">
      <xsl:sort select="price" data-type="number"/>
      <cheap id="{@id}" price="{price}"><xsl:value-of select="dc:title"/></cheap>
    </xsl:for-each>
  </xsl:variable>
  <xsl:template match="/">
    <out>
      <xsl:if test="function-available('exsl:node-set')">
        <count><xsl:value-of select="count(exsl:node-set($cheap)/cheap)"/></count>
        <first><xsl:value-of select="exsl:node-set($cheap)/cheap[1]/@id"/></first>
      </xsl:if>
      <text><xsl:value-of select="$cheap"/></text>
      <copy><xsl:copy-of select="$cheap"/></copy>
      <xsl:for-each select="exsl:node-set($cheap)/cheap[@price &gt; 5]">
        <over-five><xsl:value-of select="."/></over-five>
      </xsl:for-each>
    </out>
  </xsl:template>
</xsl:stylesheet>
